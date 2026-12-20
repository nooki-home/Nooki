# Nooki User Journeys

*Your Home. Your Intelligence.*

Companion to `product-spec.md` v2.0 and `functional-spec.md`. Decisions: `docs/decisions.md` (D1-D20). Function IDs (e.g. CAP-01) refer to the functional spec. Phases: MVP1, MVP2, P3, P4, P5. The prototype (D1, D2) renders every journey with typed mock data only: no real OCR, auth, scraping or Telegram traffic.

## Personas

Household: 2-4 members in Singapore, all with **equal rights** (D16, HH-03). Prices in S$, GST 9% (D20). Every correction to a financial record is audit-logged (PLAT-01).

| Persona | Role in journeys |
|---|---|
| **Mei (primary shopper)** | Does most grocery runs; uses the PWA on her phone in store; scans barcodes, reviews receipts, acts on Buy Now. Set up the household (J1). |
| **Daniel (Telegram partner)** | Rarely opens the app. Snaps receipts and sends them to the Nooki bot in the household group; reads bot replies and alerts. Can still approve or edit anything (equal rights). |
| **Household (shared)** | Shared shopping list, shortlist, asset register and audit log; one Telegram group chat (D12). |

Conventions: "tab bar" is the phone bottom nav (PLAT-05); desktop uses a sidebar. Market prices always show retailer, source link and timestamp (PRICE-05). Paid prices and market prices are never merged (PRICE-02).

---

## J1 First-time setup

- **Goal:** Mei creates the household, invites Daniel, and links the Telegram bot to the household group.
- **Trigger:** First launch of the installed PWA; no household exists.
- **Phase:** MVP1 (Telegram test message and alerts need MVP2 NOTIF-01).

**Steps**
1. `/settings` (empty state) → Mei signs in and taps "Create household", enters a name → household created, Mei is first member, becomes the active household (HH-04, HH-01).
2. `/settings` → "Invite member" → system generates an invite link (or sends email); Mei shares it to Daniel (HH-02).
3. Daniel opens the link, signs in, accepts → he is a full member immediately; both appear in the members list (HH-02, HH-03).
4. `/settings` → "Connect Telegram" → system shows the bot name and a one-time link code (HH-04, CAP-05).
5. Telegram (outside app) → Mei adds the Nooki bot to the household group and sends the code → bot replies that the group is linked to the household.
6. `/settings` → each member taps "Link my Telegram identity" (code sent by them in the group or DM) → sender mapped to member, so captures record who sent them (CAP-05).
7. `/settings` → "Send test message" → bot posts a test line to the group (NOTIF-01); per-type toggles shown (price drop, digest, warranty, maintenance, receipt outcome).
8. `/` → home shows an empty-state prompt "Capture your first receipt" (HOME-01; price cards hidden, not zero).

**Screens:** `/settings`, `/`, `/capture` (CTA only).
**Functions:** HH-01, HH-02, HH-03, HH-04, HH-05, CAP-05, NOTIF-01, NOTIF-06, PLAT-05.

**Edge cases and failure paths**
- Invite link expired or already used → clear message; Mei can regenerate.
- Wrong or expired link code in Telegram → bot replies with how to get a new code; nothing linked.
- Bot added to a group but never linked → files sent are rejected with linking instructions, nothing stored (CAP-05).
- A user belongs to two households → active-household switcher in `/settings`; data shown is only from the active one (HH-01, HH-05).
- Removing the last member is blocked (HH-03).
- Telegram test message fails (bot removed from group) → error shown in Settings with re-link action.

**Success outcome:** Two members share one household; the Telegram group is linked and a test message arrived; any member can do every action.

```mermaid
flowchart TD
    A[Open PWA, first launch] --> B[/settings: sign in HH-04/]
    B --> C[Create household HH-01]
    C --> D[Invite member HH-02]
    D --> E{Invite accepted?}
    E -- No / expired --> D
    E -- Yes --> F[Daniel is full member HH-03]
    F --> G[Connect Telegram: get link code CAP-05]
    G --> H[Add bot to group, send code]
    H --> I{Code valid?}
    I -- No --> G
    I -- Yes --> J[Members link own Telegram identity]
    J --> K[Send test message NOTIF-01]
    K --> L{Delivered?}
    L -- No --> G
    L -- Yes --> M[/ Home: capture first receipt/]
```

---

## J2 Capture receipt in app → auto-approved

- **Goal:** Get a receipt into the record with zero manual work.
- **Trigger:** Mei finishes shopping and has a paper receipt or e-receipt PDF.
- **Phase:** MVP1.

**Steps**
1. `/capture` → Mei chooses Camera, Upload image or Upload PDF (CAP-01, CAP-02, CAP-03) → camera/file picker opens.
2. `/capture` → she photographs (multiple pages allowed) and confirms → original stored privately (PLAT-02); receipt shows as "processing" (CAP-01).
3. `/capture` → system runs vision extraction to strict JSON with per-field confidence (EXT-01, PLAT-03) as a background job (PLAT-04), then deterministic reconciliation (EXT-02).
4. System applies the auto-approval rule: reconciles within S$0.01, retailer and date present, not a duplicate, every line matched (REV-03, REV-04, CAT-03).
5. `/capture` → status flips to "Approved (auto)"; toast "Receipt added, N items" with a link to the receipt (REV-03).
6. `/groceries` → purchases appear in history; dashboard stats updated (CAT-02, DASH-01).

**Screens:** `/capture`, `/capture/review/[id]` (read-only view of approved receipt), `/groceries`.
**Functions:** CAP-01, CAP-02, CAP-03, EXT-01, EXT-02, REV-03, REV-04, CAT-03, CAT-02, PLAT-02, PLAT-03, PLAT-04.

**Edge cases and failure paths**
- Upload fails (poor signal) → photo kept locally and retried, no duplicate created (CAP-01).
- Unsupported file type → rejected with message, nothing stored (CAP-02).
- Password-protected PDF → told it cannot be read (CAP-03).
- Extraction output schema-invalid after retries → receipt goes to review, status "extraction failed" (EXT-01).
- Any failing D15 condition (mismatch > S$0.01, unmatched line, missing date) → not auto-approved; see J3. Model confidence of 100% does not override (REV-03).
- Job failure → retries, then visible error state (PLAT-04).
- No receipt available → manual entry (CAP-04) goes through the same rule.

**Success outcome:** Receipt stored, reconciled, approved by rule with method "auto", and visible in purchase history within the 2-minute target.

---

## J3 Capture via Telegram → review → fix a line, match a product, approve

- **Goal:** Daniel's forwarded receipt becomes a verified record after a quick human fix.
- **Trigger:** Daniel sends a receipt photo to the bot in the household group.
- **Phase:** MVP1.

**Steps**
1. Telegram → Daniel posts the photo → bot replies "received" (CAP-05, NOTIF-06); receipt created with source "telegram" and sender recorded.
2. System extracts and reconciles (EXT-01, EXT-02); one line is unmatched and totals differ by S$0.20 → fails REV-03, goes to review queue.
3. Telegram → bot replies "needs review: unmatched line, total mismatch" with a deep link (NOTIF-06).
4. `/capture` → Mei opens the review queue, oldest first, with reason chips (REV-01).
5. `/capture/review/[id]` → side-by-side original image and extracted data; low-confidence fields highlighted; reconciliation difference shown (REV-02, EXT-02).
6. `/capture/review/[id]` → Mei edits the mis-read quantity → the difference drops to S$0.00; the edit is audit-logged with before/after (REV-02, PLAT-01).
7. `/capture/review/[id]` → on the unmatched line she taps "Match product", searches the catalogue or creates a product (BAR-04, CAT-01); the mapping is remembered as a prior mapping (CAT-03, BAR-06).
8. `/capture/review/[id]` → Approve is enabled once reconciled → Mei taps Approve → verified purchases created, method "manual", approver recorded (REV-05).
9. Telegram → bot posts "approved" (NOTIF-06). `/groceries` shows updated history.

**Screens:** `/capture`, `/capture/review/[id]`, `/groceries`, `/settings` (Telegram link).
**Functions:** CAP-05, NOTIF-06, EXT-01, EXT-02, REV-01, REV-02, REV-03, REV-05, CAT-01, CAT-03, BAR-04, BAR-06, PLAT-01.

**Edge cases and failure paths**
- Sender's chat not linked → file rejected with linking instructions, nothing stored (CAP-05; see J1).
- Edit leaves totals unreconciled → Approve blocked until reconciled or Mei overrides with a reason, which is logged (REV-02).
- Receipt is wrong or irrelevant → Reject: original and raw data kept, no purchase or price record (REV-05).
- Same receipt also uploaded in-app → flagged duplicate (J4).
- Unreadable photo → "extraction failed" in queue; can re-capture or enter manually (CAP-04).
- Daniel can approve too; there are no permission tiers (HH-03).

**Success outcome:** One verified purchase set exists, the fix and approval are in the audit log (who/when/before/after), the product mapping will auto-match next time, and Daniel was told the outcome.

---

## J4 Duplicate receipt submitted

- **Goal:** Never double-count a receipt.
- **Trigger:** The same receipt arrives twice (Mei uploads it after Daniel sent it on Telegram, or the same file is uploaded again).
- **Phase:** MVP1.

**Steps**
1. `/capture` → Mei uploads a receipt already captured → system hashes the file and compares retailer + date + receipt no. + total (REV-04).
2. `/capture` → same file hash: no second purchase is created; she is told "Already captured" with a link to the existing receipt (REV-04).
3. Different file but same retailer/date/number/total (e.g. Telegram photo vs PDF): receipt is created but flagged "possible duplicate", not auto-approved, and goes to review (REV-03, REV-04).
4. `/capture/review/[id]` → duplicate chip links to the original; Mei taps Reject (keeps the original file, creates no purchase) or, if it is genuinely a different receipt, edits and approves with a reason (REV-05, REV-02).
5. Telegram sender (if applicable) receives the outcome message (NOTIF-06).

**Screens:** `/capture`, `/capture/review/[id]`.
**Functions:** REV-04, REV-03, REV-01, REV-05, REV-02, NOTIF-06, PLAT-01.

**Edge cases and failure paths**
- Two genuinely separate receipts with identical retailer/date/total (no receipt no.) → flagged, reviewer decides; override with reason is audit-logged.
- Reprocessing a job after a retry → idempotent; never a second purchase (REV-04).
- Duplicate arrives after the first was already approved → still flagged; approved record untouched.

**Success outcome:** Exactly one purchase record per real receipt; the user knows why the second was not added.

---

## J5 Scan a barcode in store → product resolved → price history and Buy Now verdict

- **Goal:** In the aisle, learn what we normally pay and whether to buy now.
- **Trigger:** Mei is at a shelf and wonders if the price is good.
- **Phase:** MVP1 for scan, resolution and own price history; Buy Now verdict MVP2.

**Steps**
1. `/groceries/scan` (or `/` quick action) → Mei points the camera at the barcode → EAN/UPC/GTIN read, lookup starts within 2 s (BAR-01).
2. System checks the internal cache first, then Open Food Facts; caches the verified result (BAR-02, D9).
3. Resolved: `/groceries/[productId]` opens with name, brand, pack size and measurement basis, and identification source and confidence (BAR-02, BAR-06, CAT-01).
4. `/groceries/[productId]` → "What we paid": purchase list, lowest/average/highest unit price with retailer and date, and the price chart from stored purchases only (DASH-03, DASH-01).
5. `/groceries/[productId]` → market price card (labelled "market", with retailer, source link, "as of" timestamp) beside household history on a normalised unit basis (DASH-05, PRICE-02, PRICE-03).
6. `/groceries/[productId]` → Buy Now verdict (Buy now / Wait for a better price / Buy if needed / Insufficient data) with reasons, freshness, confidence and limitations; explanation text is LLM-written from computed numbers (BUY-01, BUY-02, BUY-03).
7. Mei optionally taps "Add to list" (LIST-01) or "Track" (PRICE-07).

**Screens:** `/groceries/scan`, `/groceries/[productId]`, `/shop` (add to list).
**Functions:** BAR-01, BAR-02, BAR-03, BAR-04, BAR-05, BAR-06, CAT-01, DASH-01, DASH-03, DASH-05, PRICE-02, PRICE-03, PRICE-07, BUY-01, BUY-02, BUY-03, LIST-01.

**Edge cases and failure paths**
- Invalid check digit → prompt to rescan or type the number (BAR-01).
- Not in cache and no OFF hit → offered manual search or "Create product" (brand, category, pack size, basis) with the scanned barcode attached; re-scan then resolves with source "manual" (BAR-04). If a receipt previously contained it, receipt-based match is offered (BAR-05).
- Product exists but this is a new pack size → added as a variant with its own barcode (BAR-03, CAT-01).
- Product never purchased → no price history; "Insufficient data" verdict, not a guess (BUY-01, DASH-03).
- Market data stale or missing → verdict Insufficient data, stale label shown (PRICE-05, BUY-01).
- Incompatible unit bases → comparison withheld with reason (PRICE-03).
- Offline in store → scan queued; cached products still resolve.
- LLM outage → verdict still shown with templated text (BUY-02).

**Success outcome:** Within seconds Mei sees the exact product, her own price history, a labelled market price, and a verdict with reasons; no number is shown without source and timestamp.

```mermaid
flowchart TD
    A[At shelf: open /groceries/scan] --> B[Scan barcode BAR-01]
    B --> C{Valid check digit?}
    C -- No --> B
    C -- Yes --> D{In internal cache?}
    D -- Yes --> H
    D -- No --> E{Open Food Facts hit?}
    E -- Yes --> F[Cache result, source=open_food_facts BAR-02] --> H
    E -- No --> G{Known from past receipt?}
    G -- Yes --> G2[Receipt-based match BAR-05] --> H
    G -- No --> G3[Manual search or create product BAR-04] --> H
    H[/groceries/productId: BAR-06 source and confidence/]
    H --> I[My price history and chart DASH-01, DASH-03]
    I --> J{Market data fresh?}
    J -- No --> K[Verdict: Insufficient data BUY-01]
    J -- Yes --> L[Deterministic verdict BUY-01]
    L --> M[Explanation from computed numbers BUY-02]
    K --> N[Add to list or Track LIST-01, PRICE-07]
    M --> N
```

---

## J6 Browse product dashboard → rising prices → product detail chart

- **Goal:** Spot staples whose price paid is creeping up.
- **Trigger:** Mei opens Groceries, or taps the rising-price card on Home.
- **Phase:** MVP1 (market comparison overlay MVP2).

**Steps**
1. `/groceries` → product list opens sorted by purchase count, descending (DASH-01).
2. `/groceries` → Mei searches or filters by date range, category, brand, retailer; stats recompute from the filtered purchases (DASH-02).
3. `/groceries` → products with a rising-price flag show the change with first/last price and dates (DASH-04).
4. `/groceries` → she taps a flagged item, e.g. milk.
5. `/groceries/[productId]` → purchase list, lowest/average/highest unit price with retailer and date, pack size and basis beside every unit price (DASH-01, PRICE-03).
6. `/groceries/[productId]` → price-paid chart; each point links to its receipt (DASH-03). From MVP2, a separate "Market" series is overlaid with distinct styling (PRICE-02, DASH-05).
7. `/groceries/[productId]` → Mei taps "Add to list" or checks the Buy Now verdict (LIST-01, BUY-01).

**Screens:** `/`, `/groceries`, `/groceries/[productId]`, `/capture/review/[id]` (receipt link, read-only).
**Functions:** DASH-01, DASH-02, DASH-03, DASH-04, DASH-05, PRICE-02, PRICE-03, CAT-02, LIST-01, HOME-01.

**Edge cases and failure paths**
- Filters yield nothing → empty state with reset (DASH-02).
- Fewer than 2 purchases → no trend line drawn, no flag (DASH-03, DASH-04).
- Infrequently purchased item with a price rise → not flagged (DASH-04).
- Pack size changed between purchases → unit prices normalised, basis shown; incompatible bases withheld (PRICE-03).
- Receipt still in review → its lines are excluded from stats (CAT-02).
- No market data → no market series drawn, no price cards on Home (PRICE-02, HOME-01).

**Success outcome:** Mei identifies which frequent items cost more than before, sees the evidence (dates, prices, receipts), and can act on it.

---

## J7 Price-drop Telegram alert → Buy Now → buy → realised saving

- **Goal:** Act on a real price drop and have the saving counted only once proven.
- **Trigger:** Nightly price run finds a tracked item at least 10% below the household average unit price paid.
- **Phase:** MVP2 (realised savings view P3).

**Steps**
1. System: nightly adapters observe prices for tracked products only, within guardrails (PRICE-01, PRICE-05, PLAT-04).
2. System: rule check, e.g. average paid S$0.50/100 g vs market S$0.44 (12% below) → alert queued, max one per product per observation change (NOTIF-02).
3. Telegram → the household group gets: product, new price, retailer, source link, timestamp, % below average (NOTIF-02, NOTIF-01).
4. `/groceries/[productId]` → Daniel taps the link; verdict card shows Buy now with reasons, freshness, confidence, limitations (BUY-01, BUY-02, BUY-03).
5. `/shop` → the cheaper option is added as **potential** saving only (SPEND-02, LIST-04). Mei adds the item to the list (LIST-01).
6. In store or online → Mei buys it. Later she captures the receipt (J2 or J3).
7. System: approval of the receipt shows a lower comparable unit price than the baseline → saving moves from potential to **realised**, with the receipt as evidence (SPEND-02, BUY-04).
8. `/insights` → realised and potential savings appear as separate figures; drill-down shows the receipt and the verdict snapshot (SPEND-02, SPEND-03, BUY-04).

**Screens:** `/groceries/[productId]`, `/shop`, `/capture`, `/capture/review/[id]`, `/insights`, `/settings` (alert toggles).
**Functions:** PRICE-01, PRICE-05, PRICE-06, NOTIF-01, NOTIF-02, BUY-01, BUY-02, BUY-03, BUY-04, LIST-01, LIST-04, SPEND-02, SPEND-03.

**Edge cases and failure paths**
- Drop of 8% (below threshold) → no alert (NOTIF-02).
- Alert type disabled in Settings → nothing sent (NOTIF-01).
- Price expired or stale when opened → verdict falls to Insufficient data; page shows the as-of time (BUY-01, PRICE-05).
- Retailer adapter switched off or robots.txt disallows → no observation, no alert; shown as "not monitored" (PRICE-06).
- Household never buys it → saving stays potential forever; realised unchanged (SPEND-02).
- Bought at a different, non-comparable pack size → no realised saving claimed unless units compare (PRICE-03).
- Daniel and Mei both act → list is shared; nothing is double counted.

**Success outcome:** Alert carried source and timestamp, the verdict was explained, and a realised saving appears only after a verified later purchase.

---

## J8 Weekly shopping list

- **Goal:** Build this week's list, see what is due, split by retailer, and see potential savings.
- **Trigger:** Weekly digest message, or Mei opens Shopping before the weekend run.
- **Phase:** P3 (verdicts and market prices need MVP2).

**Steps**
1. Telegram → weekly digest arrives with top price drops, items due, and savings shown as potential and realised separately (NOTIF-03).
2. `/shop` → Mei opens the shared list; smart suggestions show replenishment-due items with estimate basis ("based on 6 purchases") and range (LIST-02, LIST-03).
3. `/shop` → each suggestion carries its Buy Now verdict; a "Wait" item shows the reason (LIST-03, BUY-01).
4. `/shop` → she adds the due items, adds a manual item, and Daniel adds one from his phone; everyone sees all items (LIST-01).
5. `/shop` → "Optimise basket": proposed retailer split with each item's retailer, price, source, timestamp, vs the single-retailer total (LIST-04, PRICE-04).
6. `/shop` → a cheaper equivalent appears under "Alternatives", labelled and not ranked as the same product (PRICE-04).
7. `/shop` → "Potential saving: S$X" shown, with limitations (stale data, delivery fees if known) (LIST-04, SPEND-02).
8. Mei shops from the list; receipts later captured (J2/J3) feed realised savings (J7).

**Screens:** `/shop`, `/groceries/[productId]`, `/`, `/insights`.
**Functions:** LIST-01, LIST-02, LIST-03, LIST-04, PRICE-03, PRICE-04, BUY-01, SPEND-02, NOTIF-03, HOME-01.

**Edge cases and failure paths**
- Fewer than minimum purchases → no replenishment estimate shown (LIST-02).
- Nothing to report → no digest sent (NOTIF-03).
- Item has no market data → shows household price only; not included in basket optimisation (PRICE-05).
- Stale prices → flagged stale; optimisation notes it as a limitation (LIST-04).
- Retailer split saves little vs delivery fee → shown as such, saving stays "potential".
- Concurrent edits by two members → last-write per item; list shared (LIST-01).

**Success outcome:** One shared list with due items, verdict per item, retailer split, and a clearly labelled potential saving.

---

## J9 Appliance: research a fridge to purchase

- **Goal:** Choose and buy a refrigerator with evidence from online and in-store prices.
- **Trigger:** The household's fridge is failing; Mei and Daniel start researching.
- **Phase:** P4.

**Steps**
1. `/appliances` → Mei picks "Refrigerators" (only refrigerators, washers/dryers, air conditioners offered) and browses models with key specs, energy rating, warranty (APP-01).
2. `/appliances` → she shortlists three models; Daniel sees them too; prices begin tracking (APP-05, PRICE-07).
3. `/appliances/[id]` → each model shows retailer prices with source link, timestamp, promotion conditions, delivery/installation if known (APP-02, PRICE-05).
4. In a shop → Mei photographs a price tag or quote → `/appliances/[id]` "Add in-store quote": the vision LLM extracts retailer, price, date, validity; Mei confirms or corrects values (APP-03, EXT-01 pattern).
5. `/appliances/[id]` → quote saved as "in-store, manual" with the photo, entered-by and timestamp; shown in a separate series from scraped prices (APP-03).
6. `/appliances/compare` → side-by-side of 2-4 shortlisted models: differences highlighted, warranty, energy efficiency, ownership cost with running-cost assumptions displayed (APP-04).
7. `/appliances/[id]` → appliance Buy Now verdict where history is sufficient, including delivery, installation, bundles when known; else Insufficient data (APP-06, BUY-03).
8. Mei and Daniel choose a model and buy (online or in store); they capture the receipt (J2/J3) (CAP-01..05).
9. Approval of the appliance receipt creates a prefilled asset entry, continuing in J10 (APP-07).

**Screens:** `/appliances`, `/appliances/[id]`, `/appliances/compare`, `/capture`, `/capture/review/[id]`, `/appliances/assets`.
**Functions:** APP-01, APP-02, APP-03, APP-04, APP-05, APP-06, APP-07, PRICE-05, PRICE-07, BUY-03, CAP-01.

**Edge cases and failure paths**
- Category outside the first three → not offered (APP-01).
- Price-tag photo unreadable or low confidence → fields highlighted for manual typing; nothing saved until confirmed (APP-03).
- In-store quote expired (past validity) → shown as expired; excluded from automatic freshness claims (APP-03).
- Fewer than 2 or more than 4 models selected for compare → prompt to adjust (APP-04).
- Adapter off or retailer blocked → "not monitored"; online series missing, not zero (PRICE-06).
- Too little price history → verdict Insufficient data (APP-06).
- Manual quote and online price never silently combined in any chart or average (APP-03, PRICE-02).

**Success outcome:** A shortlist compared on specs and cost, in-store and online prices labelled by source, a code-decided verdict with limitations, and a purchase recorded.

---

## J10 Purchased appliance into asset register → warranty, manual, maintenance reminder

- **Goal:** Keep everything about the new fridge in one place and be reminded to maintain it.
- **Trigger:** The fridge receipt is approved, or Mei adds an existing appliance manually.
- **Phase:** P5.

**Steps**
1. `/appliances/assets` → the approved appliance receipt created an asset, prefilled with brand/model, price, retailer, date and receipt link; a "Complete details" badge shows (APP-07, ASSET-01).
2. `/appliances/assets/[id]` → Mei enters the serial number, warranty provider, start and expiry (ASSET-01, ASSET-03).
3. `/appliances/assets/[id]` → status shows Active; she uploads the PDF manual and installation record to private storage (ASSET-02, PLAT-02).
4. `/appliances/assets/[id]` → "Add maintenance task": e.g. "Clean condenser coils" every 6 months, first due date set (ASSET-04).
5. `/appliances/assets/[id]` → asset insights: age, total cost of ownership (price + logged service costs), upcoming events (ASSET-05).
6. System: 30 days before warranty expiry, one Telegram alert is sent (ASSET-03, NOTIF-04).
7. Telegram → on the due date the maintenance alert posts to the household group once (NOTIF-05).
8. `/appliances/assets/[id]` → after doing it, Mei marks the task done and optionally logs cost; next due date recalculates (ASSET-04).

**Screens:** `/appliances/assets`, `/appliances/assets/[id]`, `/settings` (alert toggles), `/`.
**Functions:** APP-07, ASSET-01, ASSET-02, ASSET-03, ASSET-04, ASSET-05, NOTIF-04, NOTIF-05, NOTIF-01, PLAT-02, HOME-01.

**Edge cases and failure paths**
- Required fields missing → validation blocks save (ASSET-01).
- Non-household user opens the manual link → access denied; signed links are short-lived (ASSET-02, PLAT-02).
- Warranty already expired → status Expired, no alert queued (ASSET-03).
- Alert type disabled or Telegram unlinked → no message; shown on Home instead (NOTIF-01).
- Alerts are sent once per expiry or due event, not repeated (NOTIF-04, NOTIF-05).
- Receipt later corrected (J12) → asset price and ownership cost update.

**Success outcome:** The appliance has serial, warranty, manual and recurring maintenance on file; the household was reminded through Telegram at the right time.

---

## J11 Insights: spending and savings

- **Goal:** Understand where money goes and how much has really been saved.
- **Trigger:** Month end, or Mei taps Insights from the tab bar.
- **Phase:** P3.

**Steps**
1. `/insights` → default view is the current month: total spend, by category and by retailer, groceries and durables (SPEND-01).
2. `/insights` → Mei changes the period or toggles category vs retailer; totals equal the sum of approved receipts for the period; receipts in review are excluded and a note says how many are pending (SPEND-01, CAT-02).
3. `/insights` → savings panel shows **Potential savings** and **Realised savings** as two separate figures with distinct labels (SPEND-02).
4. `/insights` → price-rise insights and top categories, with the savings trend (SPEND-03).
5. `/insights` → tapping any figure drills down to the underlying receipts and verdict snapshots (SPEND-03, BUY-04).
6. Telegram → the weekly digest repeats the headline figures (NOTIF-03).

**Screens:** `/insights`, `/groceries/[productId]`, `/capture/review/[id]` (read-only receipt), `/appliances/assets/[id]`.
**Functions:** SPEND-01, SPEND-02, SPEND-03, CAT-02, BUY-04, NOTIF-03, DASH-04.

**Edge cases and failure paths**
- Pending receipts in review → excluded from totals; "N receipts pending" shown with link to the queue.
- No savings evidence yet → realised shows S$0.00, with an explanation; it is never inferred (SPEND-02).
- A corrected purchase (J12) → totals recompute and the insights reflect the corrected value (REV-06).
- No data in period → empty state, not zeros without context.
- Market-based figures older than the freshness window → labelled stale (PRICE-05).

**Success outcome:** Monthly spend by category and retailer ties exactly to approved receipts; potential and realised savings are never conflated; every figure drills down to its source.

---

## J12 Correct an already-approved purchase

- **Goal:** Fix a wrong price or quantity on an approved record, with a visible audit trail.
- **Trigger:** Daniel notices a product shows S$4.80 in the chart but the receipt says S$3.80.
- **Phase:** MVP1.

**Steps**
1. `/groceries/[productId]` → Daniel taps the outlier chart point, which opens that purchase and its receipt link (DASH-03).
2. `/capture/review/[id]` → approved receipt opens beside the original image; Daniel taps "Edit approved purchase" (REV-06). Any member may do this (HH-03).
3. `/capture/review/[id]` → he changes the unit price from S$4.80 to S$3.80; reconciliation recomputed (EXT-02).
4. `/capture/review/[id]` → he adds an optional reason and saves; an audit entry records entity, member, timestamp, before, after, reason (PLAT-01).
5. System recomputes dashboard stats, price history, rising-price flags and insights (REV-06, DASH-01, DASH-04, SPEND-01).
6. `/capture/review/[id]` → "History" panel lists all changes for the record, oldest first, and cannot be edited (PLAT-01).
7. `/groceries/[productId]` → chart point and lowest/average prices now show the corrected value.

**Screens:** `/groceries/[productId]`, `/capture/review/[id]`, `/groceries`, `/insights`.
**Functions:** REV-06, REV-02, EXT-02, PLAT-01, HH-03, DASH-01, DASH-03, DASH-04, SPEND-01.

**Edge cases and failure paths**
- Edit breaks reconciliation → blocked until reconciled or overridden with a reason (REV-02).
- Two members edit the same record → each save is logged separately; the later save shows the earlier change as "before".
- Attempt to alter or delete an audit entry → refused (PLAT-01).
- Edit affects a realised saving already recorded → saving recomputed from the corrected data (SPEND-02).
- Member later removed → their audit entries remain (HH-03).
- Mistaken edit → another member can restore the prior value; this is a new audited edit.

**Success outcome:** The record is corrected, all derived figures update, and the audit trail shows who changed what, when, from and to.

---

## Screen inventory

| Route | Purpose | Journeys | Phase |
|---|---|---|---|
| `/` | Home: actionable cards (frequent products, cheaper than usual, replenishment due, recommended, appliance prices, warranties/maintenance); quick scan and capture | J1, J6, J8, J10 | MVP1 (cards phased in to P5) |
| `/capture` | Capture (camera, image, PDF, manual) and review queue with status | J2, J3, J4, J7 | MVP1 |
| `/capture/review/[id]` | Side-by-side receipt review, edit, match, approve/reject; edit approved record; audit history | J2, J3, J4, J6, J7, J9, J11, J12 | MVP1 |
| `/groceries` | Product purchase dashboard: list, search, filters, rising-price flags | J2, J6, J12 | MVP1 |
| `/groceries/[productId]` | Product detail: purchases, price chart, market overlay, Buy Now, identification provenance | J5, J6, J7, J8, J11, J12 | MVP1 (market and verdict MVP2) |
| `/groceries/scan` | Barcode scan and resolution (cache, OFF, manual create) | J5 | MVP1 |
| `/shop` | Shared shopping list, retailer split, comparisons, alternatives, potential savings | J5, J7, J8 | P3 (comparisons MVP2) |
| `/insights` | Spending by category and retailer; potential vs realised savings; price rises | J7, J8, J11, J12 | P3 |
| `/appliances` | Appliance catalogue, search, shortlist | J9 | P4 |
| `/appliances/[id]` | Model detail: online prices, in-store quotes, verdict | J9 | P4 |
| `/appliances/compare` | Side-by-side specs and ownership cost | J9 | P4 |
| `/appliances/assets` | Asset register list | J9, J10 | P5 |
| `/appliances/assets/[id]` | Asset detail: serial, warranty, documents, maintenance, insights | J10, J11 | P5 |
| `/settings` | Household, members, invites, Telegram link, alert toggles, adapter health | J1, J3, J7, J10 | MVP1 (alerts and adapters MVP2) |
