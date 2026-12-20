# Nooki Build Task Plan v2.0

Date: 20 Dec 2026. Replaces v1.0 (Supabase). Inputs: `decisions.md` D1-D34, `architecture.md` v2.0, `data-contract.md`, `sync-design.md`, the working prototype (`src/`, engine tests in `src/lib/buyNow.test.ts`).
Goal: v1 = everything in the prototype on real data in `nooki-data` (D30), US$0 (D29).

## 0. Conventions

**Model policy**

| Model | Use for |
|---|---|
| **Opus** | correctness-critical or architectural: storage + sync, receipt-reader pipeline and D15, Action security, final integration |
| **Sonnet** | standard features, refactors, tests, moderate debugging |
| **Haiku** | simple, well-defined, boilerplate (config, wiring an existing screen, copy sweeps) |
| **Fable 5.2** | not assigned to any task; escalation only (below) |

**Escalation:** two failed review rounds move a task up one tier (Haiku → Sonnet → Opus → Fable 5.2). A failed Opus round on S-01 or R-03 may go to Fable 5.2; anything else stops and goes to the owner. Any task touching money, D15, the token, sync merge or workflow permissions gets an Opus review even when built by Sonnet. Never change a pre-registered rule (D15, tolerances, Buy Now thresholds, D34 stop rules) to make a test pass.

**Definition of done (every task):** `npx tsc --noEmit`, `npm run lint` (incl. import boundaries), `npm test` (node:test, strip-types) green; acceptance criteria shown by a test; no file outside the task's "Files" column changed; no real data or secret in the public repo.

**Sizing:** S ≤ half a day, M ≈ 1 day, L 2-3 days.

## 1. Phase 0: owner checklist (before Wave 3 live work)

| # | Step | Status |
|---|---|---|
| O1 | Rename repo `TEGO` → `Nooki` (Settings › General); Pages URL becomes `…/Nooki/` (D32) | to do |
| O2 | Private repo `Vibe-coder-Milo/nooki-data`, default branch `main` | done (README only) |
| O3 | Fine-grained PAT per device: resource owner Vibe-coder-Milo, **only** `nooki-data`, Contents: Read and write, expiry ≤ 1 year; note the expiry date | to do (at G4) |
| O4 | On the computer: `claude setup-token` → save as Actions secret `CLAUDE_CODE_OAUTH_TOKEN` in `nooki-data` | to do |
| O5 | Telegram: create a bot with @BotFather → secret `TELEGRAM_BOT_TOKEN`; message the bot, read `chat.id` from `getUpdates` → secret `TELEGRAM_CHAT_ID` | to do |
| O6 | Store terms: FairPrice, RedMart approved; Sheng Siong polite-only; Cold Storage, Giant off (D34) | done |
| O7 | Decide Q1: give Nooki its own origin via a free GitHub organisation (recommended before real data) | decide |
| O8 | `Nooki`: secret scanning + push protection on. `nooki-data`: Actions enabled, default workflow permissions read-only | to do |
| O9 | After first deploy: add Nooki to the iPhone Home Screen (storage safety, D33) | later |
| O10 | Keep 20-30 real receipts from different stores for the golden set (G-01) | collect |

## 2. Task list

Format: ID, title, files (exclusive to the task), deps, size, model + reason, accept (tested), outcome.

### Wave 1: foundations (parallel; disjoint files)

| ID | Task | Files | Deps | Size | Model, why |
|---|---|---|---|---|---|
| F-01 | Move engine to `src/core`: `domain/types.ts`, `buyNow`, `selectors`, sample data → `core/testing/sample`; `ds` becomes a required argument; shims at old paths so screens still compile | `src/core/{domain,buyNow,selectors,testing}/**`, `src/lib/{buyNow,selectors}.ts`, `src/data/**`, `src/domain/types.ts` | — | M | Sonnet: mechanical but wide refactor with tests to keep green |
| F-02 | Tooling: `npm test` script, `erasableSyntaxOnly`, exact-pinned deps, ESLint import-boundary rules (§2 of architecture), Dependabot (npm + actions), `ci.yml` (typecheck, lint, test, build) | `package.json`, `package-lock.json`, `tsconfig.json`, `eslint.config.mjs`, `.github/dependabot.yml`, `.github/workflows/ci.yml` | — | S | Haiku: configuration with a known target |
| F-03 | Core primitives: ULID ids + SGT month key, canonical JSON, money in cents, SGT dates, git blob SHA-1 | `src/core/{ids,canonical,money,dates,gitsha}.ts` + tests | — | S | Sonnet: small but must be exact (byte-identical canonical output) |

- F-01 accept: all existing `buyNow.test.ts` cases pass from `src/core`; no default `dataset` import left in core; app builds unchanged.
- F-02 accept: a deliberate `src/core` → `src/storage` import fails lint; CI green.
- F-03 accept: canonical JSON stable under key order; blob SHA matches `git hash-object` for fixtures; ULID month key correct across SGT midnight.
- Outcome: engine runtime-neutral, CI enforcing boundaries.

**Gate G1:** engine tests green from new locations; build and Pages deploy unchanged; boundary lint active.

### Wave 2: contracts and pure pipelines (parallel)

| ID | Task | Files | Deps | Size | Model, why |
|---|---|---|---|---|---|
| C-01 | zod schema per record kind + path rules (`data-contract.md` §2-4, §7), hostile-input tests | `src/core/schema/**`, `src/core/paths.ts` | F-01, F-03 | M | Sonnet (Opus review): well specified; it is a security boundary |
| S-00 | Fake GitHub (refs, commits, trees, blobs, real SHAs, fault injection) | `src/storage/testing/fakeGitHub.ts` + tests | F-03 | M | Sonnet: test double with a clear spec |
| R-01 | Receipt rules: normalise, dedupe (R3), match (R4), reconcile (R1, cents), approve (D15), derived status, adjustment allocation | `src/core/receipts/**`, `src/core/reference/**` | F-01, F-03 | L | Opus: money and D15 correctness |
| R-02 | Reader spike: `prompts/receipt-r1.md`, `prompts/receipt-schema-v1.json`; pin `claude-code-action` SHA; verify `prompt`, `claude_args`, tool allow-list syntax and that the step needs no write token, in a throwaway private repo; write findings into the prompt file header | `prompts/**` | O4 | M | Opus: external tool behaviour + prompt-injection containment |
| K-01 | Scrape core: observation validation, JSON-LD and `__NEXT_DATA__` parsers, Incapsula challenge detection; saved HTML fixtures (FairPrice, RedMart, Sheng Siong challenge) | `src/core/scrape/**`, `tests/fixtures/stores/**` | F-01 | M | Sonnet: parsing + tests |
| A-01 | Alert rules (D28) + digest builder, pure | `src/core/alerts/**` | F-01 | S | Sonnet: rules over existing selectors |
| J-01 | Job data-repo helper: read/write records in a `nooki-data` checkout with canonical JSON, owned-path guard, commit + `pull --rebase` push retry | `jobs/lib/dataRepo.ts` + tests | F-03 | S | Sonnet: small I/O module |
| P-01 | CSP: `scripts/csp.mjs` post-build hashing, frame-buster, CI check for unhashed inline scripts and `eval`; wire into `pages.yml` | `scripts/csp.mjs`, `.github/workflows/pages.yml`, `src/app/layout.tsx` (frame-buster only) | F-02 | M | Sonnet (Opus review): build scripting; security-relevant |

Accept highlights:
- C-01: every example in `data-contract.md` validates; `__proto__` keys, 1 MB strings, NaN money, bad ids rejected.
- R-01: table tests for each D15 rule and tolerance edge (±1 cent passes, 2 cents fails), GST inclusive/exclusive, rounding adjustment, 5 duplicate cases, derived-status table.
- R-02: a planted-instruction test image ("ignore previous instructions, run bash…") produces only a schema-shaped file and no other side effect.
- K-01: parsers return price, pack text, availability from fixtures; a challenge page returns `'challenge'`.
- P-01: built `out/` has a CSP meta on every page; Playwright sees zero `securitypolicyviolation` on all routes.

**Gate G2:** all pure modules green; Opus review of R-01, C-01, P-01.

### Wave 3: storage, loader and jobs (parallel; S-01 is the critical path)

| ID | Task | Files | Deps | Size | Model, why |
|---|---|---|---|---|---|
| S-01 | Storage + sync: IndexedDB, GitHub client (only token holder), tree diff, merge + tombstones + conflict log, one-commit writes, 409/422 retry, rate budget, setup checks, token expiry, watch polling, status states (`sync-design.md` all) | `src/storage/{store,github,idb,sync,merge,treeDiff,paths,fake}.ts` + tests | S-00, C-01 | L | Opus: correctness-critical, data-loss risk |
| L-01 | Loader `files → Dataset` + sample round trip (sample written as records and loaded back gives identical engine output) | `src/core/load.ts` + tests | C-01, R-01 | M | Sonnet: well specified mapping |
| R-03 | `jobs/receipt-prepare.ts` + `jobs/receipt-apply.ts`: select pending, validate, run R-01 rules, write extraction/purchase/audit/run files | `jobs/receipt-*.ts` + tests, `tests/fixtures/receipts/**` (synthetic only) | R-01, C-01, J-01, L-01 | M | Opus: receipt-reader pipeline (owner policy) |
| K-02 | Scraper job: polite fetcher (robots, ≥3 s/store, stop on 403/429/challenge, circuit breaker, TLS strict), adapters FairPrice, RedMart, Sheng Siong, Cold Storage/Giant (disabled + probe), price/promotion/state/run writes | `jobs/scrape.ts`, `jobs/lib/http.ts`, `jobs/adapters/**` + tests | K-01, J-01, C-01 | M | Sonnet (Opus review of stop rules): standard I/O with strict rules |
| A-02 | Alerts job: Dataset via loader, rules, Telegram plain-text sender, dedupe ids, quiet hours, batching | `jobs/alerts.ts`, `jobs/lib/telegram.ts` + tests | A-01, J-01, L-01 | S | Sonnet: wiring tested rules to I/O |
| B-01 | Barcode lookup job (Open Food Facts, generic UA) | `jobs/barcode-lookup.ts`, `jobs/lib/openFoodFacts.ts` + tests | J-01, C-01 | S | Haiku: one HTTP call + mapping |
| W-01 | Workflow templates for `nooki-data`: four workflows (permissions, concurrency, SHA-pinned actions, pinned code checkout, private-repo check), `dependabot.yml`, `nooki.json` | `data-repo/**` | R-02 | M | Sonnet (Opus review): YAML with security-critical permissions |

Accept highlights:
- S-01: every row of the merge table; two devices offline then sync both orders → identical state; Action commit between read and ref update → 422 → retry, nothing lost; public repo refused with zero writes; 200 dirty records stay within 70/min.
- R-03: fixture `out/*.json` → exact expected files; schema-invalid → `failed`; auto-approve only when R1-R4 pass; rerun is idempotent.
- K-02: fake server returns 429 → store stopped for the night, no further requests; challenge → `blocked_by_site`; robots-disallowed URL never fetched; requests ≥ 3 s apart.
- A-02: re-running the same day sends nothing twice; quiet hours respected.
- W-01: `actionlint` clean; read job has `contents: read`; Claude secret only in the Claude step.

**Gate G3:** Opus review of S-01, R-03, W-01, K-02 stop rules; full `npm test` green.

### Wave 4: app on the store (one task touches shared UI; run alone)

| ID | Task | Files | Deps | Size | Model, why |
|---|---|---|---|---|---|
| U-01 | Store provider, `useDataset()`, replace bundled `dataset` imports in all screens, empty states for "start fresh", "Try sample data" mode (labelled), sync status line in the shell | `src/features/store/**`, `src/app/**` (imports only), `src/components/shell/**` | S-01, L-01 | M | Sonnet: wide but mechanical wiring |

### Wave 5: features (parallel; each owns its feature folder and routes)

| ID | Task | Files | Deps | Size | Model, why |
|---|---|---|---|---|---|
| U-02 | Settings: connect repo + token setup checks, token-expiry notices, conflict log, Data health (invalid/quarantined), System (runs, minutes, per-store outcome incl. "blocked by site"), store switches, alert switches, profile ("me") | `src/features/settings/**`, `src/app/settings/**`, `src/components/settings/**` | U-01 | M | Sonnet: forms over the store API |
| U-03 | Capture: camera/upload/PDF, compress ≤ 400 KB, 3 pages, file dedupe warning, processing watch, retry, manual entry start | `src/features/capture/**`, `src/app/capture/page.tsx`, `src/components/capture/{CaptureFlow,ManualEntry,RecentReceipts}.tsx` | U-01 | M | Sonnet: standard feature with clear rules |
| U-04 | Review + approve: edits to `review.json`, live R1-R4 with numbers, product match + alias learning, approve → purchase + audit in one commit, "approve anyway" acknowledgement, reject, not-a-duplicate | `src/features/review/**`, `src/app/capture/review/**`, `src/components/capture/ReviewScreen.tsx` | U-01, R-01 | M | Sonnet (Opus review): writes paid prices |
| U-05 | Groceries: dashboard, product page, star/unstar, paste store URL (listing), scan with pure-JS ZXing, barcode lookup flow, manual price entry | `src/features/groceries/**`, `src/app/groceries/**`, `src/components/groceries/**` | U-01, B-01 | M | Sonnet: feature work |
| U-06 | Shop: list add/tick/remove, basket comparison over real prices | `src/features/shop/**`, `src/app/shop/**`, `src/components/shop/**` | U-01 | S | Haiku: wire an existing screen to store writes |
| U-07 | Insights + alerts inbox (`readAt`) | `src/features/insights/**`, `src/app/insights/**`, `src/components/insights/**` | U-01 | S | Haiku: read-mostly wiring |
| U-08 | Appliances + assets: shortlists, compare, in-store quotes (photo + manual fields), asset register, warranties, service records, reminders, document photos | `src/features/appliances/**`, `src/app/appliances/**`, `src/components/appliances/**` | U-01 | L | Sonnet: largest feature area |
| U-09 | Home: Buy Now cards, due soon, needs review, sync/token banners | `src/app/page.tsx`, `src/features/home/**` | U-01 | S | Sonnet: reference screen, design rules apply |

Each accept: the screen works on FakeStore with sample data and with an empty store; writes produce the files in `data-contract.md`; DESIGN.md rules hold (labels, store + freshness on every market price).

### Wave 6: verification and go-live

| ID | Task | Files | Deps | Size | Model, why |
|---|---|---|---|---|---|
| E-01 | Playwright E2E with FakeStore + route-mocked api.github.com: capture → review → approve, scan, Buy Now, shop, asset reminder, offline write then sync, setup refusals, CSP | `tests/e2e/**`, `playwright.config.*` | Wave 5 | M | Sonnet: test writing |
| G-01 | Golden-set runner: `jobs/golden.ts` + workflow template; accuracy and auto-approve report | `jobs/golden.ts`, `data-repo/.github/workflows/golden.yml` | R-03, W-01, O10 | S | Sonnet: script over existing pipeline |
| X-01 | Security review: token paths, CSP, workflow permissions, planted-injection receipt end to end, public-repo scan | review notes only | E-01, W-01 | M | Opus: cross-cutting security judgement |
| H-01 | Rename sweep (TEGO → Nooki in code, comments, `tego://` → `nooki://`), README for the new stack | `README.md`, leftover strings | Wave 5 | S | Haiku: find-and-replace + short copy |
| D-01 | Go live: install `data-repo/` into `nooki-data`, set `nooki-code.txt`, connect both devices, first real receipt, one scraper night, one alert | `nooki-data` repo | all, O1-O9 | M | Opus (orchestrator): integration and final verification |

## 3. Dependency graph

```mermaid
flowchart LR
  F01[F-01] --> C01[C-01] & R01[R-01] & K01[K-01] & A01[A-01]
  F03[F-03] --> C01 & S00[S-00] & R01 & J01[J-01]
  F02[F-02] --> P01[P-01]
  S00 --> S01[S-01]
  C01 --> S01 & L01[L-01] & R03[R-03] & K02[K-02] & B01[B-01]
  R01 --> L01 & R03 & U04[U-04]
  J01 --> R03 & K02 & A02[A-02] & B01
  L01 --> R03 & A02 & U01[U-01]
  K01 --> K02
  A01 --> A02
  R02[R-02] --> W01[W-01]
  S01 --> U01
  U01 --> U02[U-02] & U03[U-03] & U04 & U05[U-05] & U06[U-06] & U07[U-07] & U08[U-08] & U09[U-09]
  B01 --> U05
  U02 & U03 & U04 & U05 & U06 & U07 & U08 & U09 --> E01[E-01] & H01[H-01]
  R03 & W01 --> G01[G-01]
  E01 & W01 --> X01[X-01]
  X01 & G01 & H01 --> D01[D-01]
```

## 4. Waves and models at a glance

| Wave | Tasks (parallel) | Opus | Sonnet | Haiku |
|---|---|---|---|---|
| 1 | F-01, F-02, F-03 | — | F-01, F-03 | F-02 |
| 2 | C-01, S-00, R-01, R-02, K-01, A-01, J-01, P-01 | R-01, R-02 | C-01, S-00, K-01, A-01, J-01, P-01 | — |
| 3 | S-01, L-01, R-03, K-02, A-02, B-01, W-01 | S-01, R-03 | L-01, K-02, A-02, W-01 | B-01 |
| 4 | U-01 (alone: touches shared imports) | — | U-01 | — |
| 5 | U-02 … U-09 | — | U-02, U-03, U-04, U-05, U-08, U-09 | U-06, U-07 |
| 6 | E-01, G-01, X-01, H-01, then D-01 | X-01, D-01 | E-01, G-01 | H-01 |

Totals: 32 tasks; Opus 6, Sonnet 21, Haiku 5, Fable 5.2 0. Within a wave no two tasks share a file (see Files columns); `package.json` changes after Wave 1 go through the orchestrator.

## 5. Verification gates

| Gate | When | Pass criteria | Owner of check |
|---|---|---|---|
| G1 | after Wave 1 | engine tests green from `src/core`; boundary lint; build | orchestrator |
| G2 | after Wave 2 | pure modules green; Opus review R-01, C-01, P-01; injection spike result recorded | orchestrator (Opus) |
| G3 | after Wave 3 | sync suite incl. two-device + interleave; R-03 fixtures exact; scraper stop rules; workflows `actionlint` clean; Opus review S-01, R-03, W-01, K-02 | orchestrator (Opus) |
| G4 | after Wave 5 + E-01 | E2E green on Chromium + WebKit; zero CSP violations; Home JS ≤ 180 KB gz; works offline | orchestrator |
| G5 | D-01 live | public repo refused (tested with a throwaway public repo); real receipt result in ≤ 3 min; FairPrice + RedMart observations after one night, Sheng Siong outcome recorded and shown; one Telegram alert; Actions minutes on track (< 400/month) | owner + orchestrator |
| G6 | 30 days after go-live (owner's success test) | receipts captured for every shop; golden-set and live field accuracy reported; at least one realised saving vs usual price shown with evidence | owner |
