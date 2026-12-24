# Nooki

**Your Home. Your Intelligence.** A mobile-first web app (PWA) for a Singapore household: receipts, grocery
prices, shopping lists and home appliances.

Live: https://nooki-home.github.io/Nooki/ (you can try it with sample data).

## How the pieces fit

- **App** (this repo): a static Next.js site on GitHub Pages. There is no server and no database service.
- **Data**: your own private `nooki-data` repo, one JSON file per record. The app reads and writes it through
  the GitHub API with a fine-grained token that you enter in Settings. It keeps a local copy in the browser.
- **Background jobs**: GitHub Actions in `nooki-data` read receipts (Claude), check store prices, send
  Telegram alerts and look up barcodes. They run this repo's code at the commit pinned in
  `nooki-data/.github/nooki-code.txt`, so a change here reaches them only when the owner moves the pin.

## Run locally

Node 22.

```bash
npm ci
npm run dev      # http://localhost:3000
npm test
npm run lint
npx tsc --noEmit
```

Build as deployed, then add the Content Security Policy:

```bash
NEXT_PUBLIC_BASE_PATH=/Nooki npm run build
node scripts/csp.mjs out
```

## Layout

| Path | What |
|---|---|
| `src/core` | Pure logic: record schemas, money, dates, receipt rules, Buy Now, alerts, store URL and pack parsing, sample data. Runs in the app and in the jobs |
| `src/storage` | GitHub client, local copy (IndexedDB) and sync |
| `src/features` | Screen logic and components, one folder per area |
| `src/app`, `src/components`, `src/lib` | Routes, shared UI and view helpers |
| `jobs` | Node entry points for the Actions, and the store adapters |
| `data-repo` | Template installed into `nooki-data`: workflows and repo marker |
| `prompts` | Receipt reader prompt and output schema |
| `docs` | Specs, architecture, data contract, decisions log |

Imports between these folders are limited by ESLint (`docs/architecture.md` section 2). For example, `src/`
never imports `jobs/`. Colours come from the CSS tokens in `src/app/tokens.css` and `globals.css`; see `DESIGN.md`.

## Owner setup

Follow [`data-repo/README.md`](data-repo/README.md).

## Privacy

This code repo is public. Household data stays in the private `nooki-data` repo. No secrets go in code: job
secrets are GitHub Actions secrets in `nooki-data`, and the app's token stays on your device and is sent only
to `api.github.com`.
