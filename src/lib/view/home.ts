// Everything the Home screen shows, worked out once from the dataset (no screen-local arithmetic).
import type { Dataset } from "../../core/domain/dataset.ts";
import type { ApplianceBuyNowFacts, BuyNowRecommendation, GroceryBuyNowFacts } from "../../core/domain/types.ts";
import { recommendAll, recommendAppliance } from "../../core/buyNow/buyNow.ts";
import { frequentProducts, monthlySpendByCategory, replenishmentEstimates, retailerBasketComparison, reviewQueue, upcomingAssetEvents } from "../../core/selectors/selectors.ts";
import { monthName } from "../../core/dates.ts";
import { formatRelative } from "../format.ts";
import { SPEND_GROUPS } from "../insights.ts";
import { productName } from "./names.ts";
import { productSeries } from "./series.ts";
import { isRunningOut, isSnoozed } from "./shoppingList.ts";
import { groceriesMonthToDate } from "./spend.ts";
import type { PriceHistoryOption } from "@/components/charts/PriceHistoryPicker";

export const MAX_CHEAPER = 3;
export const MAX_RUNNING = 4;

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

  const months = monthlySpendByCategory(ds).slice(-6);
  const spendData = months.map((m) => {
    const row: Record<string, number | string> = { month: monthName(m.month, true) + (m.partial ? "*" : "") };
    for (const g of SPEND_GROUPS) row[g.key] = +g.cats.reduce((s, c) => s + (m.byCategory[c] ?? 0), 0).toFixed(2);
    return row as { month: string } & Record<string, number>;
  });
  const applianceMonths = months.filter((m) => m.appliances > 0).map((m) => ({ month: m.month, amount: m.appliances }));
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

  const cheaperIds = cheaper.map(({ r }) => r.productId);
  const historyFor = (productId: string, group: PriceHistoryOption["group"]): PriceHistoryOption | undefined => {
    const s = productSeries(ds, productId);
    if (!s || s.points.length < 3) return undefined;
    return { id: productId, group, name: productName(ds, productId), pack: { points: s.points, usual: s.usual, basis: s.basis }, soldByWeight: s.soldByWeight };
  };
  const historyOptions = [
    ...cheaperIds.map((id) => historyFor(id, "Cheaper than usual")),
    ...frequentProducts(ds, 12)
      .filter((p) => !cheaperIds.includes(p.productId))
      .slice(0, 8)
      .map((p) => historyFor(p.productId, "You buy often")),
  ].filter((o): o is PriceHistoryOption => Boolean(o));

  const shortlist = ds.shortlists.find((s) => s.status === "open");
  const topPick = shortlist?.items.slice().sort((a, b) => a.rank - b.rank)[0];
  const topAppliance = topPick ? ds.appliances.find((a) => a.id === topPick.productId) : undefined;
  // A shortlist can name a model whose record is gone; the engine throws for those.
  const applianceRec: BuyNowRecommendation | undefined = topAppliance ? recommendAppliance(topAppliance.id, ds) : undefined;
  const applianceFacts = applianceRec?.facts as ApplianceBuyNowFacts | undefined;
  const assetEvents = upcomingAssetEvents(ds).slice(0, 2);

  return {
    cheaper,
    goodPriceCount: cheaperAll.length,
    running,
    runningCount: runningAll.length,
    review,
    spendData,
    spend,
    applianceMonths,
    basket: { rows: basketRows, commonCount: basket.commonItems.length, age: basketAge, cheapest: cheapestBasket, dearest: dearestBasket },
    historyOptions,
    topAppliance,
    applianceRec,
    applianceFacts,
    assetEvents,
  };
}
