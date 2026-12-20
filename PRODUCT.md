# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Primary: the household's main shopper in Singapore, on a phone. Two scenes: a quick check standing in a supermarket aisle (bright fluorescent light, one hand, a trolley in the other), and a longer look at home in the evening after a shop or when planning the week. Other household members (equal rights) mostly capture receipts, often by sending a photo to the Nooki Telegram bot.

## Product Purpose
Nooki ("Your Home. Your Intelligence.") is a personal Home Hub that tracks what the household buys, what it actually paid, when it will need things again, where they are cheaper, and which appliances it owns. Success: the shopper opens Home and knows in three seconds what to do today: what is cheaper than usual right now, what is running out, which receipts need a look.

## Positioning
The household's own approved receipts are the source of truth. Paid prices and observed market prices are kept apart and never blended; every market price carries its retailer and how fresh it is. Verdicts ("Buy now", "Wait", "Buy if needed", "Insufficient data") are decided by transparent rules in code; AI only explains them. Potential savings are never shown as realised.

## Operating Context
Singapore grocery retailers: FairPrice, Sheng Siong, Cold Storage, Giant, RedMart. Appliance retailers: Courts, Harvey Norman, Best Denki, Gain City. SGD, 9% GST. Capture by in-app camera/upload/PDF/manual and Telegram bot. Alerts arrive in a Telegram household group. Mobile-first installable PWA; desktop gets a richer layout.

## Capabilities and Constraints
Modules: grocery capture and review, product purchase dashboard, barcode scanning, price intelligence and Should I Buy Now, shopping list and retailer basket comparison, appliances (compare, shortlist, in-store quotes) and home asset register (warranty, service, reminders), spending insights. Prototype runs on synthetic mock data; Next.js + Tailwind. Full spec in docs/.

## Brand Commitments
Name Nooki; tagline "Your Home. Your Intelligence." The owner explicitly rejects: a bank/finance-app feel, walls of numbers, cutesy or gamified devices (mascots, badges, streaks, confetti), and dark/techy neon looks.

## Evidence on Hand
No real receipts, prices or users yet; all prototype data is synthetic and must be labelled as such where it could be mistaken for real. No logo asset exists.

## Product Principles
1. Actions before analytics: Home leads with what to do today; charts support decisions, never decorate.
2. Show the evidence: every price says where and when it came from; every verdict says why and what it doesn't know.
3. Fewer, clearer numbers: one headline figure per item, detail on demand.
4. Calm, not clinical: a household tool, not a trading terminal or a game.

## Accessibility & Inclusion
Must be legible in bright supermarket light and usable one-handed on a phone: strong contrast, large tap targets, primary actions within thumb reach. Charts must not rely on colour alone.
