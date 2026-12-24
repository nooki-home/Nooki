---
version: 1
slug: "src-app-page-tsx"
primary_target: "src/app/page.tsx"
related_targets: []
---

# Surface: Home (/)

Mode: Operate. Audience: the household's main shopper, on a phone in a bright supermarket aisle or at home in the evening. Job: know in three seconds what to do today. Constraints: actions before analytics; every market price shows retailer + freshness; potential savings never shown as realised; no bank feel, no walls of numbers, nothing cutesy, nothing dark/techy. Graphs wanted: price history vs my average, spending by category per month, retailer basket comparison. Data is synthetic and labelled so.

## Direction contract

Superseded 17 Nov 2026 by owner request ("The yellow looks too loud, very amature looking, same for the graph"): visual system restyled to Hallmark Studio with a periwinkle accent (cool proof paper, crop-marked sheets, blue-black ink, Hedvig Letters Serif heads and figures over Geist), owner-chosen. The layout, the price-tag signature (now set on the sheet), the actions-first order and the pinned glass tab bar remain. Stamp and record live in src/app/globals.css.

THESIS: Home is the shelf edge of your own kitchen: each thing worth acting on is a price tag you can read at arm's length. It refuses the category-default grid of same-size KPI cards and the hero spend number.

OWN-WORLD: Supermarket shelf-edge tags. Cool grey shelf-rail ground, white tags with a hairline edge and a soft drop shadow, ink-black prices set in a condensed grotesk (Barlow Condensed) over Barlow body; promo yellow is the one loud colour and only ever means "cheaper than you usually pay"; verdict colours (pine green buy, slate wait, clay low-stock) carry state. Ink-black top bar like the price rail. Owner pin (quote: "For iphone, i wan to have 5 buttons at the bottom style, and a quick capture in the middle.. glass style"): phone tab bar is a floating iOS-style glass bar, Home · Groceries · raised promo-yellow Capture · Shop · Insights; Appliances moves to a header button and a Home card.

STORY: The shopper sees today's three kinds of action (cheaper now, running low, receipts to check), trusts them because each tag says where and when the price was seen and how it compares to what they paid, and taps a tag to buy, wait or review.

FIRST VIEWPORT: Phone: ink bar with Nooki wordmark and date; one line "3 things today"; then the first two shelf tags of "Cheaper than usual", each: product + pack left, big price right, unit-price strip beneath with your average, yellow corner flash with the saving, verdict chip. Capture is the raised centre of the glass tab bar, in thumb reach. Desktop: tags column left (actions), charts column right (spend by month, basket across retailers, price watch).

FORM: Shelf tag, my top-ranked grounded candidate (1 of 7), chosen by the owner over the assigned hawker-board direction; seed:1b2edaaad3794dcf. Signature move: the ShelfTag component with its unit-price strip and yellow promo flash, reused on every product surface.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
