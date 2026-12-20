# Screen agent brief (shared)

You are building one area of the Nooki clickable prototype at /workspace/tego (Next.js 16 App Router, React 19, TS strict, Tailwind v4, recharts). Several agents work in parallel in the same tree, each on different routes.

Read first, in order: DESIGN.md (the locked design system, binding), PRODUCT.md, AGENTS.md (Next 16 differs from training data; check node_modules/next/dist/docs/ before using unfamiliar APIs, e.g. async `params` in dynamic routes), then src/app/page.tsx (the reference screen; copy its patterns), src/components/layout/Screen.tsx (ScreenHeader, ScreenGrid, Section, Panel, EmptyNote), src/components/tag/* (ShelfTag, Verdict), src/components/charts/* (PriceWatch, SpendByMonth, BasketCompare, PriceHistoryPicker), src/lib/format.ts, src/lib/selectors.ts, src/lib/buyNow.ts, src/domain/types.ts, src/data/index.ts (`dataset`). Spec: docs/functional-spec.md and docs/user-journeys.md for your function IDs and journeys.

Rules:
- Touch ONLY your own folders listed in your task. Do not edit shared files (globals.css, tokens.css, layout.tsx, Screen.tsx, components/ui, components/shell, components/tag, components/charts, src/data, selectors.ts, buyNow.ts, domain types). If you need a new pure helper, put it in your own new file `src/lib/<area>.ts`. If a shared change is truly needed, describe it in your report instead.
- Every figure comes from the dataset via selectors or your own pure helpers; never type a number. Money via formatSGD; comparing figures use `.font-num`. Every market price shows store and freshness. Potential savings never shown as realised.
- Server components by default; `"use client"` only for interactive parts. Interactions are prototype-local state (no persistence), with realistic states: empty, loading where something "processes", error, success confirmation inline (no modals unless essential).
- Accessibility: real labels on inputs, buttons that say what they do, 44px targets, keyboard focus works, charts not colour-only.
- Phone first (390px) then desktop (1280–1440, two-up equal-height rows via ScreenGrid). No horizontal scroll at 390px.
- Never run `next build`, `next dev` or `next start` (a shared server is running). Verify with `npx tsc --noEmit` (fix errors in YOUR files only; ignore other agents' in-progress files) and `npx eslint <your folders>`.
- Do not commit. Final reply ≤120 words: routes and files created, function IDs covered, anything stubbed, any shared-file change you need.
