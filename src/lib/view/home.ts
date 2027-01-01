// Everything the Home screen shows, worked out once from the dataset (no screen-local arithmetic).
import type { Dataset } from "../../core/domain/dataset.ts";
import type { GroceryBuyNowFacts } from "../../core/domain/types.ts";
import { recommendAll } from "../../core/buyNow/buyNow.ts";
import { potentialVsRealisedSavings, replenishmentEstimates, retailerBasketComparison, reviewQueue, upcomingAssetEvents } from "../../core/selectors/selectors.ts";
import { formatRelative } from "../format.ts";
import { isRunningOut, isSnoozed, storedList } from "./shoppingList.ts";
import { groceriesMonthToDate } from "./spend.ts";

export const MAX_CHEAPER = 3;
/** On a phone Home shows fewer deal cards so the top of Running low fits on the second screen. */
export const MAX_CHEAPER_PHONE = 2;
export const MAX_RUNNING = 5;

export function homeModel(ds: Dataset) {
  // Cheaper than usual: count every one that qualifies, then show the strongest few.
  const cheaperAll = recommendAll(ds)
    .filter((r) => r.variant === "grocery")
    .map((r) => ({ r, f: r.facts as GroceryBuyNowFacts }))
    .filter(({ r, f }) => r.verdict === "buy_now" && (f.pctDiffVsAvgPaid ?? 0) < 0 && f.currentUnitPrice && f.currentShelfPrice)
    .sort((a, b) => (a.f.pctDiffVsAvgPaid ?? 0) - (b.f.pctDiffVsAvgPaid ?? 0));
  const cheaper = cheaperAll.slice(0, MAX_CHEAPER);

  const rank = { high: 0, medium: 1, low: 2, none: 3 } as const;
  const runningAll = replenishmentEstimates(ds)
    .filter((e) => (e.status === "due" || e.status === "soon") && e.confidence !== "none" && e.nextDueOn)
    .sort((a, b) => (a.nextDueOn ?? "").localeCompare(b.nextDueOn ?? "") || rank[a.confidence] - rank[b.confidence])
    .filter((e) => isRunningOut(ds, e.nextDueOn) && !isSnoozed(ds, e.productId));
  const running = runningAll.slice(0, MAX_RUNNING);

  const review = reviewQueue(ds);

  const spend = groceriesMonthToDate(ds);

  const weekNeeds = replenishmentEstimates(ds).filter((e) => e.status === "due" || e.status === "soon");
  const basket = retailerBasketComparison(weekNeeds.map((e) => ({ productId: e.productId, quantity: 1 })), ds);
  const basketRows = basket.retailers
    .filter((r) => r.commonTotal > 0)
    .map((r) => ({ retailer: r.retailerName, total: +r.commonTotal.toFixed(2), missing: r.missing.length }));
  const basketObserved = basket.retailers.flatMap((r) => r.lines.map((l) => l.observedAt)).filter(Boolean) as string[];
  const basketAge = basketObserved.length ? formatRelative(basketObserved.sort()[0], ds.now) : "date unknown";
  const cheapestBasket = [...basketRows].sort((a, b) => a.total - b.total)[0];
  const dearestBasket = [...basketRows].sort((a, b) => b.total - a.total)[0];

  const assetEvents = upcomingAssetEvents(ds).slice(0, 2);

  // Saved: the same receipts-only figure Insights shows (paid below your usual price). Never potential savings.
  const savings = potentialVsRealisedSavings(ds);
  const saved = { total: savings.realised.total, since: savings.periodStart, count: savings.realised.entries.length };

  // Still to buy on the saved shopping list (ticked and receipt-covered items left out).
  const toBuy = storedList(ds).filter((i) => !i.checked).length;

  return {
    cheaper,
    cheaperAll,
    goodPriceCount: cheaperAll.length,
    running,
    runningCount: runningAll.length,
    review,
    spend,
    basket: { rows: basketRows, commonCount: basket.commonItems.length, age: basketAge, cheapest: cheapestBasket, dearest: dearestBasket },
    assetEvents,
    saved,
    toBuy,
  };
}
