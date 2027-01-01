# Design: Nooki

The locked system. Every screen reads this first and all screens share it. Change it on purpose; the file is the rule.

## System
- Genre: editorial · Shape: app screen (mobile-first PWA, desktop rail at md+)
- Theme: Studio (by request) with a periwinkle accent (by request, replaces Studio's orange)
- Axes: light/serif-display/cool · posture: restrained
- Home (`src/app/page.tsx`) is the reference screen: copy its patterns before inventing new ones.

## Tokens
`src/app/tokens.css` (Studio scaffold) plus the overrides at the top of `src/app/globals.css` are the source of truth. Roles:
```css
:root {
  --color-paper: oklch(97.2% 0.006 215);  --color-paper-2: oklch(94% 0.009 215);  --color-paper-hi: oklch(99% 0.004 215);
  --color-ink: oklch(16% 0.032 250);  --color-ink-2: oklch(34% 0.022 245);  --color-muted: oklch(49% 0.018 240);  --color-rule: oklch(84% 0.010 225);
  --color-accent: oklch(76% 0.11 268);   /* periwinkle: fills only */
  --color-accent-2: oklch(48% 0.17 268); /* deep periwinkle: small accent text, chart emphasis */
  --color-accent-ink: oklch(16% 0.032 250);  --color-focus: oklch(48% 0.17 268);
  --chart-peri-1/2/3: deep / mid / light periwinkle series;  --chart-ink-1..4: neutral ramp for categories
  --font-display: Hedvig Letters Serif (400 only);  --font-body: Geist 400/500/600;  figures: Geist tabular (.font-num)
  --radius-card: 3px;  --radius-pill: 3px;  --rule-hair: 1px;  --shadow-sheet (paper objects only)
}
```
Dark mode is defined in `globals.css` (`prefers-color-scheme: dark`); never hard-code a colour, every value goes through a token or a Tailwind token class (`bg-surface`, `text-muted`, `border-hairline`, `text-accent-text`, `bg-accent`, `text-accent-contrast`, `bg-shelf`).

## Type
- Hedvig (`font-display`, or plain h1/h2/h3) for headings, big lone figures (prices, stat numbers) and the wordmark. Never in running text, labels or buttons.
- Geist for everything else. Labels: a step smaller, sentence case, `text-muted`. Never uppercase, never letter-spaced labels, never mono.
- Screen title (h1) ~2.75rem phone / 3.5rem desktop; section heads (h2) 1.5rem; body 16px; small 14/13px.

## Surfaces
- `.sheet`: paper-hi, 1px hairline border all round, soft close shadow (Jan 2027: the lone ink rule on top and the long drop shadow were dropped). No crop marks (removed Jan 2027: they stuck out past card edges and read as misalignment). Lists live in a sheet with `divide-y divide-hairline` rows; rows are links with `hover:bg-surface-2`.
- `.proof` (dot grid) only on a screen's header band. No cards inside cards, no gradients, no glass except the phone tab bar.
- Section pattern: `Section` (h2 + optional underlined action link) then a sheet. On lg, pair sections two-up with their tops aligned; cards keep their own height (stretching a short card to match its neighbour left big empty boxes). One full-width row for wide charts.

## Colour use
- Periwinkle fill (`bg-accent text-accent-contrast`): the one primary action per view, the capture button, the winning bar in a comparison.
- Deep periwinkle text (`text-accent-text`): only short state labels ("Good time to buy", "−14% vs usual"). Good news and plain state only. Everything else ink.
- Amber text (`text-warning`): needs attention, never good news: "2 days overdue", "Price rising", "To check", "Hard to read". Red (`text-negative`) is for errors and sums that do not add up. The words always say it too.
- Charts: one series argues in periwinkle; others are ink tints or lighter periwinkle; 1px solid gridlines; axes in S$; series named in words (legend or direct labels), never colour alone; tooltips show price and store.

## Controls
- Primary: periwinkle fill, ink text, 3px radius, min-height 44px, Geist 500.
- Secondary: 1px ink border, transparent, same radius and height. Text links: ink with a 2px periwinkle underline.
- Inputs/selects: 44px, 1px `border-muted`, 3px radius, periwinkle focus ring. Use native controls (select, input, button) with all states: hover, focus-visible, active, disabled, loading, error, empty.

## Content rules
- Money is `S$` with two decimals; figures that compare use `.font-num`. Every market price shows store and freshness ("Giant, seen today"). Potential savings are never shown as realised. Verdicts come from the engine (`src/core/buyNow`); screens read numbers through `useDataset()` and the view selectors in `src/lib/view/` (one definition per fact); never type a figure.
- No middle-dot separators (use commas or separate lines), no emoji, no eyebrow labels above headings, no decorative status dots.
- Data is sample data: say "Prototype with sample …" once per screen header.

## Folding and removing
- `Fold`: a "+" heading that opens in place, for forms and reference facts that are not needed on most visits (add, edit, manage, advanced). Never fold something that needs action; open it instead.
- `RemoveButton`: every remove without an undo asks once, in place ("Yes, remove", "Keep").
- On a phone, filters fold behind one button so the first results show on the first screen.

## Words
- Say what the person would say: "appliance", not "asset"; "to check", not "needs review"; "running low" everywhere; "less than", not "vs" in sentences. Dates always read "26 Nov 2026".
- Saved records keep their terse text; `plainDetail` and `readableDates` turn it into plain words on screen.

## Shell
- Phone: sticky top bar (wordmark + tagline, Appliances and Household icons) and the owner-pinned floating glass tab bar: Home, Groceries, Capture (raised periwinkle centre), List, Insights. Leave ~9rem bottom padding.
- Desktop (md+): paper-2 side rail with all destinations and "Add a receipt".

## Motion
- Still. State changes only (`--dur-micro`, `--dur-short`); no entrance animations; reduced motion respected.

## Exports
`tokens.css` + `globals.css` in this project (Tailwind v4 `@theme inline`).
