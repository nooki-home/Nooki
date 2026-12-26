# nooki-data

The owner's private data repository for Nooki: one JSON file per record (layout and writers:
`docs/data-contract.md` in the Nooki repo) and the GitHub Actions that do the background work. The app
reads and writes it from the owner's devices; nothing here is public.

This folder (`data-repo/` in the Nooki repo) is the template that gets installed into `nooki-data`.

## What is in it

| Path | What |
|---|---|
| `nooki.json` | Repo marker (`format: nooki-data`, `version: 1`). The app stops if it is missing or different |
| `.github/nooki-code.txt` | Commit SHA of `nooki-home/Nooki` the Actions run. Every workflow refuses to run until it is a 40-character SHA |
| `.github/workflows/*.yml` | The four jobs below |
| `.github/dependabot.yml` | Weekly PRs that bump the SHA-pinned actions |

## Workflows

Every job: refuses to run unless this repository is private; checks out the Nooki code at the SHA in
`.github/nooki-code.txt` into `./nooki` and refuses to run it unless that commit is on the Nooki `main` branch
(a device key can edit `nooki-code.txt`, and GitHub serves fork and pull-request commits by SHA); Node 22; `npm ci --ignore-scripts`; least `permissions` per job;
one concurrency group per workflow (runs queue, never cancel each other); all actions pinned by commit SHA;
a timeout on every job. Commits are made by `github-actions[bot]` with `GITHUB_TOKEN`, which does not trigger
other workflows, so results never loop.

| Workflow | When | What it does | Token | Secrets |
|---|---|---|---|---|
| `receipt-inbox.yml` | push to `inbox/**` | Trigger only: holds no secrets and runs nothing; when it finishes it starts `receipt-reader.yml` (claude-code-action does not accept push events) | none | none |
| `receipt-reader.yml` | after `receipt-inbox` (a new receipt photo or a retry); daily 03:07 SGT retry sweep; manual run | **prepare** picks up to 5 pending receipts (`jobs/receipt-prepare.ts`) and stages only their page images; **read** runs Claude (`anthropics/claude-code-action`, owner's subscription) with only Read and Write to `out/`, no shell, no web, no git; **apply** validates the JSON, reconciles totals, applies the auto-approve rules and commits `receipts/…` (+ purchase, audit, run) (`jobs/receipt-apply.ts`) | prepare, read: `contents: read`; apply: `contents: write` | `CLAUDE_CODE_OAUTH_TOKEN`, only in the Claude step |
| `scraper.yml` | nightly 02:17 SGT; manual run with `store` and `probe` | Shelf prices of starred products from enabled stores, politely (robots.txt, 3 s per request, stops on 403/429/bot challenge) (`jobs/scrape.ts`). `probe: true` makes one robots + one page request to one store and writes nothing | scrape: `contents: write`; probe: `contents: read` | none |
| `alerts.yml` | daily 08:17 SGT; Sunday 18:43 SGT; manual run | Telegram alerts: price drops, running out, warranty, maintenance; weekly digest on Sunday from 18:00 SGT. Quiet 22:00-08:00; never sends the same alert twice (`jobs/alerts.ts`). Exits 0 with run status `not_configured` when the Telegram secrets are missing | `contents: write` | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, only in the send step |
| `barcode-lookup.yml` | push to `lookups/**`; manual run | Looks up unknown barcodes on Open Food Facts and writes `lookups/<gtin14>.result.json` (`jobs/barcode-lookup.ts`) | `contents: write` | none |

Actions minutes (GitHub Free: 2,000 a month for private repos; each job is rounded up to a whole minute):
receipt-reader ~5 per run (3 jobs), ~40 runs ≈ 200, plus the daily sweep ≈ 30; scraper ~4 × 30 ≈ 120; alerts 1 × (30 + 4) ≈ 34;
barcode-lookup ≈ 10. About **395 a month (~20%)**. Settings ›
System in the app shows the minutes used.

## Owner setup

1. Create the private repository `nooki-data` in your own account (private is required; every job refuses
   to run otherwise, and so does the app).
2. Copy this folder's contents into it (keep `.github/`) and push to `main`.
3. Put the Nooki release commit in `.github/nooki-code.txt`: the full 40-character SHA of a commit on the
   `claude/tego-prototype` branch (the default) of `nooki-home/Nooki` whose CI passed (the jobs refuse any other commit). Protect that branch in
   that repo (no force pushes, no deletion) so a release commit cannot be replaced. Bump it yourself on each release; the jobs run exactly that code.
4. Settings › Secrets and variables › Actions › New repository secret:
   - `CLAUDE_CODE_OAUTH_TOKEN`: run `claude setup-token` on your computer (Claude Pro or Max) and paste the
     token. It lasts about a year; the app shows reader failures with reason `auth` when it expires.
   - `TELEGRAM_BOT_TOKEN`: from @BotFather for your own bot.
   - `TELEGRAM_CHAT_ID`: your own chat with the bot (send it a message, then read the id from
     `https://api.telegram.org/bot<token>/getUpdates` on your computer).
5. Settings › Actions › General:
   - Workflow permissions: **Read repository contents and packages permissions** (read-only default). The
     workflows ask for `contents: write` only in the jobs that commit.
   - Leave "Allow GitHub Actions to create and approve pull requests" off.
   - Actions permissions: if you restrict which actions may run, allow those created by GitHub plus
     `anthropics/claude-code-action@*` and `oven-sh/setup-bun@*` (the Claude action uses it internally), and
     tick "Require actions to be pinned to a full-length commit SHA" if offered.
6. Settings › Code security: turn on Dependabot alerts and version updates (uses `.github/dependabot.yml`).
   Review each Dependabot PR before merging it, especially ones for `anthropics/claude-code-action`.
7. Never re-run the receipt reader with "Enable debug logging": it makes the Claude step print the full
   session (receipt text) into the log.
8. Check: Actions › scraper › Run workflow with `probe: true` and store `fairprice`; then add a receipt in
   the app and watch receipt-reader run.
