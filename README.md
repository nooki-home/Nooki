# Nooki

**Your Home. Your Intelligence.** A mobile-first PWA for a Singapore household to track grocery purchases,
prices, shopping lists and home appliances.

This is a **clickable prototype with mock data only**: no real database, OCR, auth or scraping.

## Live prototype

- URL pattern: `https://<owner>.github.io/<repo>/` (sample data only; nothing real is stored or sent).
- Deploys: a push to the default or prototype branch triggers `.github/workflows/pages.yml`, which builds the static export and publishes it to GitHub Pages (repo Settings > Pages > Source: GitHub Actions). No Vercel (D19).
- Public code, private data (D21): the repo and prototype are public; real household data will live only in Supabase behind Auth and per-household Row Level Security. Secrets live only in Supabase secrets and GitHub Actions encrypted secrets, never in the repo or the site.

## Run locally

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm run lint
```

Stack: Next.js (App Router), TypeScript strict, Tailwind CSS v4, recharts, lucide-react.
All colours come from CSS tokens in `src/app/globals.css`; components must never use raw colours so style
variants can be made by changing tokens only. Shared UI lives in `src/components/ui/`.

## Docs

- `docs/decisions.md`: decisions log (scope, prototype, scraping guardrails, etc.)
- `docs/product-spec.md`: product spec
- `docs/source/`: source requirements
