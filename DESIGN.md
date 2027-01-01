# Design: Nooki

The locked system. Every screen reads this first and all screens share it. Change it on purpose; the file is the rule.

## System
- Theme: Enamel kitchenware, sky pastel colourway (owner-chosen 1 Jan 2027 from mock-ups; replaced Hallmark Studio with its serif, dot-grid title band and ink rule).
- The world: white enamel tiffin and mugs with a painted rim. Cool enamel-white ground, a soft sky band, rounded white containers with a pale blue rim, cobalt for rims and actions.
- Axes: light/sans/cool · posture: calm, sturdy, friendly, never cutesy
- Home (`src/app/page.tsx`) is the reference screen: copy its patterns before inventing new ones.

## Tokens
`src/app/tokens.css` plus the roles at the top of `src/app/globals.css` are the source of truth:
```css
:root {
  --color-paper: oklch(97.6% 0.007 250);   /* enamel-white ground */
  --color-paper-2 / --color-band: oklch(91.8% 0.033 250);  /* sky band and rail */
  --color-paper-3 / --color-band-2: oklch(87.5% 0.045 252); /* rail hover */
  --color-paper-hi / --color-sheet: oklch(99.6% 0.002 250); /* containers */
  --color-ink: oklch(25% 0.05 265);  --color-ink-2: oklch(34% 0.04 262);  --color-muted: oklch(46% 0.035 258);
  --color-rule: oklch(88% 0.035 252);      /* the pale blue rim */
  --color-accent: oklch(47.5% 0.15 260);   /* cobalt: actions, links, rims of the tier, the camera */
  --color-accent-2: oklch(41% 0.15 260);   /* cobalt hover */
  --color-accent-ink: white;  --color-accent-soft: oklch(94% 0.03 252);
  --color-good: oklch(47% 0.12 155);       /* green: only "cheaper than usual" / saved / good time to buy */
  --chart-peri-1/2/3: cobalt ramp (name kept);  --chart-ink-1..4: neutral navy ramp
  --font-display and --font-body: Schibsted Grotesk 400–800
  --radius-card: 16px;  --radius-pill (controls): 10px;  --shadow-sheet: short soft lift
}
```
Dark mode is defined in `globals.css` (`prefers-color-scheme: dark`): deep navy ground, a darker blue band, light cobalt actions. Never hard-code a colour; use token classes (`bg-surface`, `bg-band`, `text-muted`, `border-hairline`, `text-accent-text`, `bg-accent`, `text-accent-contrast`, `text-positive`, `bg-shelf`).

## Typography
- Schibsted Grotesk throughout. Headings (h1/h2/h3) bold 700, tracking -0.02em. Big lone figures (`.font-display`): 800.
- Prices (`.font-num`) are proportional lining figures: the face's tabular point is a full figure wide and split prices into "S$0 . 17".
- Labels: a step smaller, sentence case, `text-muted`. Never uppercase, never letter-spaced, never mono.
- Screen title (h1) 2.25rem phone / 3rem desktop (Home 2.5/3.25); section heads (h2) 1.3125rem; body 16px; small 14/13px.

## Surfaces
- `.band` (phone only, below md): the top of every screen is one continuous sky band (top bar, sample strip, title and subline) ending in a 28px rounded bottom edge. From md the rail carries the colour and titles sit on the ground.
- `.tier` (signature, Home): today's counts stacked like a tiffin carrier, 2px cobalt rim around and between, sitting on the band's bottom edge on a phone; a row of four on wider screens.
- `.sheet`: white, 1.5px pale-blue rim all round, 16px radius, short soft lift. Lists live in a sheet with `divide-y divide-hairline` rows; rows are links with `hover:bg-surface-2`.
- No rules across the page, no dot grids, no crop marks, no cards inside cards, no gradients, no glass except the phone tab bar.
- Section pattern: `Section` (h2 + optional cobalt action link) then a sheet. On lg, pair sections two-up with their tops aligned; cards keep their own height.

## Colors
- Cobalt fill (`bg-accent text-accent-contrast`): the primary action per view, the capture button, the winning bar in a comparison, the selected segment.
- Cobalt text (`text-accent-text`): links, the active nav item, counts in the tier.
- Green (`text-positive`): only good news about price: "−14% vs usual", "Good time to buy", "Saved", split saving. Never decoration.
- Amber (`text-warning`): needs attention: "2 days overdue", "Price rising", "To check". Red (`text-negative`): errors and sums that do not add up. The words always say it too.
- Charts: one series argues in cobalt; others are navy tints or lighter cobalt; series named in words, never colour alone.

## Components
- Primary: cobalt fill, white text, 10px radius, min-height 44px, weight 500–600.
- Secondary: 1px border, transparent, same radius and height. Text links: cobalt, underline on hover.
- Inputs/selects: 44px, 1px `border-muted`, 10px radius, cobalt focus ring. Native controls with all states.
- Saved records keep their terse text; `plainDetail` and `readableDates` turn it into plain words on screen.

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
- Phone: sticky sky top bar (wordmark + tagline, Appliances and Settings icons), no rule under it, and the owner-pinned floating glass tab bar: Home, Groceries, Capture (raised cobalt centre), Shopping, Insights. Active tab: cobalt icon on a pale blue pill. Leave ~9rem bottom padding.
- iPad portrait (md): slim sky icon rail. Desktop (lg+): sky rail with labels, the active item a white raised container with cobalt text, "Add a receipt" in cobalt.

## Motion
- Still. State changes only (`--dur-micro`, `--dur-short`); no entrance animations; reduced motion respected.

## Exports
`tokens.css` + `globals.css` in this project (Tailwind v4 `@theme inline`).
