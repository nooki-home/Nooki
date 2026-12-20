/**
 * Shim (F-01): selectors moved to src/core/selectors. Core requires `ds`; these wrappers bind the
 * sample dataset when a screen omits it, so the app behaves identically. Remove with U-01.
 */
import { dataset } from '../core/testing/sample/index.ts';
import * as C from '../core/selectors/selectors.ts';

export * from '../core/selectors/selectors.ts';
export type { Dataset } from '../core/selectors/selectors.ts';

type Ds = typeof dataset;

export const productStats = (productId: string, ds: Ds = dataset) => C.productStats(productId, ds);
export const allProductStats = (ds: Ds = dataset) => C.allProductStats(ds);
export const frequentProducts = (ds: Ds = dataset, limit?: number) => C.frequentProducts(ds, limit);
export const risingPrices = (ds: Ds = dataset, opts?: Parameters<typeof C.risingPrices>[1]) => C.risingPrices(ds, opts);
export const monthlySpendByCategory = (ds: Ds = dataset) => C.monthlySpendByCategory(ds);
export const spendByRetailer = (ds: Ds = dataset, opts?: Parameters<typeof C.spendByRetailer>[1]) => C.spendByRetailer(ds, opts);
export const replenishmentFor = (productId: string, ds: Ds = dataset, today?: string) => C.replenishmentFor(productId, ds, today);
export const replenishmentEstimates = (ds: Ds = dataset, today?: string) => C.replenishmentEstimates(ds, today);
export const priceHistory = (productId: string, ds: Ds = dataset) => C.priceHistory(productId, ds);
export const retailerBasketComparison = (basket: Parameters<typeof C.retailerBasketComparison>[0], ds: Ds = dataset, opts?: Parameters<typeof C.retailerBasketComparison>[2]) => C.retailerBasketComparison(basket, ds, opts);
export const potentialVsRealisedSavings = (ds: Ds = dataset, opts?: Parameters<typeof C.potentialVsRealisedSavings>[1]) => C.potentialVsRealisedSavings(ds, opts);
export const reviewQueue = (ds: Ds = dataset) => C.reviewQueue(ds);
export const upcomingAssetEvents = (ds: Ds = dataset, opts?: Parameters<typeof C.upcomingAssetEvents>[1]) => C.upcomingAssetEvents(ds, opts);
